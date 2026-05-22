import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "..", "data");
const dbPath = path.join(dataDir, "lavanderia.sqlite");

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

/** Estados de línea por tipo de servicio (orden del flujo). */
const LINE_FLOW_BY_TYPE = Object.freeze({
  LAVANDERIA: ["ABIERTO", "LAVADO", "SECO", "LISTO"],
  TINTORERIA: ["ABIERTO", "LAVADO", "LISTO"],
  PLANCHADO: ["ABIERTO", "LISTO"],
  OTRO: ["LISTO"],
});

const ALL_LINE_STATUSES = ["ABIERTO", "LAVADO", "SECO", "LISTO"];

const LINE_PROGRESS_RANK = Object.freeze({
  ABIERTO: 0,
  LAVADO: 1,
  SECO: 2,
  LISTO: 3,
});

db.exec(`
  CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('LAVANDERIA', 'TINTORERIA', 'PLANCHADO', 'OTRO')),
    unit TEXT NOT NULL DEFAULT 'pieza',
    price REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folio TEXT UNIQUE,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    received_at TEXT NOT NULL,
    promise_date TEXT,
    delivery_mode TEXT NOT NULL DEFAULT 'No',
    status TEXT NOT NULL DEFAULT 'ABIERTO'
      CHECK (status IN ('ABIERTO', 'EN_PROCESO', 'LISTO', 'ENTREGADO', 'CERRADO')),
    notes TEXT NOT NULL DEFAULT '',
    subtotal REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS order_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    service_id INTEGER NOT NULL REFERENCES services(id),
    quantity REAL NOT NULL DEFAULT 1,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    container TEXT NOT NULL DEFAULT '',
    observations TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ABIERTO'
      CHECK (status IN ('ABIERTO', 'LAVADO', 'SECO', 'LISTO'))
  );

  CREATE TABLE IF NOT EXISTS order_status_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT (datetime('now')),
    note TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS cash_cuts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    opened_at TEXT NOT NULL DEFAULT (datetime('now')),
    closed_at TEXT,
    cash_start REAL NOT NULL DEFAULT 0,
    cash_end REAL,
    total_efectivo REAL NOT NULL DEFAULT 0,
    total_transferencia REAL NOT NULL DEFAULT 0,
    total_tarjeta REAL NOT NULL DEFAULT 0,
    total_garantia REAL NOT NULL DEFAULT 0,
    total_otro REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ABIERTO'
      CHECK (status IN ('ABIERTO', 'CERRADO')),
    notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cut_id INTEGER NOT NULL REFERENCES cash_cuts(id),
    order_id INTEGER NOT NULL REFERENCES orders(id),
    method TEXT NOT NULL
      CHECK (method IN ('EFECTIVO', 'TRANSFERENCIA', 'TARJETA', 'GARANTIA', 'OTRO')),
    amount REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS cut_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cut_id INTEGER NOT NULL REFERENCES cash_cuts(id),
    description TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL
      CHECK (method IN ('EFECTIVO', 'TRANSFERENCIA', 'TARJETA', 'GARANTIA', 'OTRO')),
    amount REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_orders_client ON orders(client_id);
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_received ON orders(received_at);
  CREATE INDEX IF NOT EXISTS idx_payments_cut ON payments(cut_id);
  CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_cut ON cut_expenses(cut_id);
  CREATE INDEX IF NOT EXISTS idx_cuts_status ON cash_cuts(status);

  CREATE TABLE IF NOT EXISTS line_garment_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_line_id INTEGER NOT NULL REFERENCES order_lines(id) ON DELETE CASCADE,
    responsible_name TEXT NOT NULL,
    counted_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS line_garment_count_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    count_id INTEGER NOT NULL REFERENCES line_garment_counts(id) ON DELETE CASCADE,
    garment_type TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0)
  );

  CREATE INDEX IF NOT EXISTS idx_garment_counts_line ON line_garment_counts(order_line_id);
`);

const cutColsInit = db.prepare("PRAGMA table_info(cash_cuts)").all();
const cutColNamesInit = new Set(cutColsInit.map((c) => c.name));
for (const col of [
  "gasto_efectivo",
  "gasto_transferencia",
  "gasto_tarjeta",
  "gasto_garantia",
  "gasto_otro",
]) {
  if (!cutColNamesInit.has(col)) {
    db.exec(`ALTER TABLE cash_cuts ADD COLUMN ${col} REAL NOT NULL DEFAULT 0`);
  }
}

const clientCols = db.prepare("PRAGMA table_info(clients)").all();
const clientColNames = new Set(clientCols.map((c) => c.name));
if (!clientColNames.has("address")) {
  db.exec("ALTER TABLE clients ADD COLUMN address TEXT NOT NULL DEFAULT ''");
}

const orderLineCols = db.prepare("PRAGMA table_info(order_lines)").all();
const orderLineColNames = new Set(orderLineCols.map((c) => c.name));
if (!orderLineColNames.has("container")) {
  db.exec("ALTER TABLE order_lines ADD COLUMN container TEXT NOT NULL DEFAULT ''");
}
if (!orderLineColNames.has("observations")) {
  db.exec("ALTER TABLE order_lines ADD COLUMN observations TEXT NOT NULL DEFAULT ''");
  db.exec(
    `UPDATE order_lines SET observations = notes
     WHERE TRIM(COALESCE(observations, '')) = '' AND TRIM(COALESCE(notes, '')) != ''`
  );
}

if (!orderLineColNames.has("status")) {
  db.exec(
    "ALTER TABLE order_lines ADD COLUMN status TEXT NOT NULL DEFAULT 'ABIERTO'"
  );
  db.exec(`
    UPDATE order_lines SET status = (
      SELECT o.status FROM orders o WHERE o.id = order_lines.order_id
    )
  `);
}
if (!orderLineColNames.has("wash_responsible")) {
  db.exec("ALTER TABLE order_lines ADD COLUMN wash_responsible TEXT NOT NULL DEFAULT ''");
}
if (!orderLineColNames.has("washed_at")) {
  db.exec("ALTER TABLE order_lines ADD COLUMN washed_at TEXT");
}

/** Un conteo por línea: eliminar duplicados (se conserva el más reciente) y crear índice único. */
const garmentCountDupes = db
  .prepare(
    `SELECT order_line_id FROM line_garment_counts
     GROUP BY order_line_id HAVING COUNT(*) > 1`
  )
  .all();
if (garmentCountDupes.length > 0) {
  db.exec(`
    DELETE FROM line_garment_count_items
    WHERE count_id IN (
      SELECT id FROM line_garment_counts
      WHERE id NOT IN (
        SELECT MAX(id) FROM line_garment_counts GROUP BY order_line_id
      )
    );
    DELETE FROM line_garment_counts
    WHERE id NOT IN (
      SELECT MAX(id) FROM line_garment_counts GROUP BY order_line_id
    );
  `);
}
try {
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_garment_counts_one_per_line ON line_garment_counts(order_line_id)"
  );
} catch {
  /* datos aún inconsistentes; el POST en API sigue validando un solo conteo */
}

const orderCols = db.prepare("PRAGMA table_info(orders)").all();
const orderColNames = new Set(orderCols.map((c) => c.name));
if (!orderColNames.has("delivery_mode")) {
  db.exec("ALTER TABLE orders ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'No'");
}

/** Ampliar CHECK de services para incluir OTRO (SQLite no permite alterar CHECK). */
const servicesMaster = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'services'")
  .get();
if (servicesMaster?.sql && !servicesMaster.sql.includes("'OTRO'")) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE services_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('LAVANDERIA', 'TINTORERIA', 'PLANCHADO', 'OTRO')),
      unit TEXT NOT NULL DEFAULT 'pieza',
      price REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO services_new SELECT * FROM services;
    DROP TABLE services;
    ALTER TABLE services_new RENAME TO services;
    PRAGMA foreign_keys = ON;
  `);
}

/** Ampliar estados de línea: LAVADO, SECO; quitar EN_PROCESO/ENTREGADO/CERRADO en líneas. */
const orderLinesMaster = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'order_lines'")
  .get();
if (orderLinesMaster?.sql && orderLinesMaster.sql.includes("EN_PROCESO")) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE order_lines_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      service_id INTEGER NOT NULL REFERENCES services(id),
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL,
      line_total REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      container TEXT NOT NULL DEFAULT '',
      observations TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ABIERTO'
        CHECK (status IN ('ABIERTO', 'LAVADO', 'SECO', 'LISTO'))
    );
    INSERT INTO order_lines_new (
      id, order_id, service_id, quantity, unit_price, line_total,
      notes, container, observations, status
    )
    SELECT
      id, order_id, service_id, quantity, unit_price, line_total,
      notes, container, observations, status
    FROM order_lines;
    DROP TABLE order_lines;
    ALTER TABLE order_lines_new RENAME TO order_lines;
    PRAGMA foreign_keys = ON;
  `);
  db.exec(`
    UPDATE order_lines SET status = 'LAVADO'
    WHERE status = 'EN_PROCESO'
      AND service_id IN (SELECT id FROM services WHERE type IN ('LAVANDERIA', 'TINTORERIA'));
    UPDATE order_lines SET status = 'LISTO'
    WHERE status = 'EN_PROCESO'
      AND service_id IN (SELECT id FROM services WHERE type IN ('PLANCHADO', 'OTRO'));
    UPDATE order_lines SET status = 'LISTO'
    WHERE status IN ('ENTREGADO', 'CERRADO');
    UPDATE order_lines SET status = 'LISTO'
    WHERE service_id IN (SELECT id FROM services WHERE type = 'OTRO');
  `);
}

function lineFlowForType(serviceType) {
  return LINE_FLOW_BY_TYPE[serviceType] || LINE_FLOW_BY_TYPE.LAVANDERIA;
}

function initialLineStatus(serviceType) {
  return lineFlowForType(serviceType)[0];
}

function nextLineStatus(serviceType, current) {
  const flow = lineFlowForType(serviceType);
  const i = flow.indexOf(current);
  if (i < 0 || i >= flow.length - 1) return null;
  return flow[i + 1];
}

function canLineTransition(serviceType, from, to) {
  return nextLineStatus(serviceType, from) === to;
}

function rowClient(r) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    address: r.address ?? "",
    notes: r.notes,
    active: Boolean(r.active),
  };
}

function rowService(r) {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    unit: r.unit,
    price: r.price,
    active: Boolean(r.active),
  };
}

const ORDER_STATUS = [
  "ABIERTO",
  "EN_PROCESO",
  "LISTO",
  "ENTREGADO",
  "CERRADO",
];

const NEXT_STATUS = {
  ABIERTO: "EN_PROCESO",
  EN_PROCESO: "LISTO",
  LISTO: "ENTREGADO",
  ENTREGADO: "CERRADO",
};

const STATUS_RANK = Object.freeze({
  ABIERTO: 0,
  EN_PROCESO: 1,
  LISTO: 2,
  ENTREGADO: 3,
  CERRADO: 4,
});

/** Estado de la orden = cuello de botella según avance de las líneas (hasta LISTO). */
function aggregateOrderStatusFromLineStatuses(statuses) {
  if (!statuses || !statuses.length) return "ABIERTO";
  let minRank = 99;
  for (const s of statuses) {
    const r = LINE_PROGRESS_RANK[s];
    if (r !== undefined && r < minRank) minRank = r;
  }
  if (minRank > 3 || minRank < 0) return "ABIERTO";
  if (minRank === 3) return "LISTO";
  if (minRank === 0) return "ABIERTO";
  return "EN_PROCESO";
}

function canTransition(from, to) {
  return NEXT_STATUS[from] === to;
}

const SERVICE_UNITS = ["pieza", "kilogramo", "servicio"];

const SERVICE_UNIT_ALIASES = Object.freeze({
  pieza: "pieza",
  piezas: "pieza",
  kg: "kilogramo",
  kilogramo: "kilogramo",
  kilogramos: "kilogramo",
  servicio: "servicio",
  servicios: "servicio",
});

function normalizeServiceUnit(raw, defaultUnit = "pieza") {
  if (raw === undefined || raw === null || raw === "") return defaultUnit;
  const key = String(raw).trim().toLowerCase();
  return SERVICE_UNIT_ALIASES[key] || (SERVICE_UNITS.includes(key) ? key : null);
}

/** Personas autorizadas para registrar conteo de prendas (Lavar). */
const GARMENT_COUNT_RESPONSIBLES = Object.freeze([
  "Cecy",
  "Rocio",
  "Paola",
  "Ivone",
  "Gustavo",
  "Oscar",
  "Rodrigo",
  "Raul",
]);

/** Tipos de prenda (orden alfabético). OTRO se elige en UI y se guarda texto libre. */
const GARMENT_TYPES = Object.freeze([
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
]);

const GARMENT_TYPE_OTHER = "OTRO";

function normalizeGarmentCountResponsible(raw) {
  const name = String(raw ?? "").trim();
  if (!name) return null;
  return GARMENT_COUNT_RESPONSIBLES.includes(name) ? name : null;
}

function normalizeGarmentType(raw) {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (t.toUpperCase() === GARMENT_TYPE_OTHER) return null;
  const upper = t.toUpperCase();
  if (GARMENT_TYPES.includes(upper)) return upper;
  return t;
}

const PAYMENT_METHODS = [
  "EFECTIVO",
  "TRANSFERENCIA",
  "TARJETA",
  "GARANTIA",
  "OTRO",
];

function normalizePaymentMethod(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const key = String(raw)
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return PAYMENT_METHODS.includes(key) ? key : null;
}

function getOpenCut() {
  return db
    .prepare(
      `SELECT * FROM cash_cuts WHERE status = 'ABIERTO' ORDER BY id DESC LIMIT 1`
    )
    .get();
}

function recalcCutTotals(cutId) {
  const payRows = db
    .prepare(
      `SELECT method, COALESCE(SUM(amount), 0) AS total
       FROM payments WHERE cut_id = ? GROUP BY method`
    )
    .all(cutId);
  const expRows = db
    .prepare(
      `SELECT method, COALESCE(SUM(amount), 0) AS total
       FROM cut_expenses WHERE cut_id = ? GROUP BY method`
    )
    .all(cutId);
  const ingresos = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0]));
  const gastos = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0]));
  for (const r of payRows) {
    if (ingresos[r.method] !== undefined) ingresos[r.method] = r.total;
  }
  for (const r of expRows) {
    if (gastos[r.method] !== undefined) gastos[r.method] = r.total;
  }
  db.prepare(
    `UPDATE cash_cuts SET
      total_efectivo = @efectivo,
      total_transferencia = @transferencia,
      total_tarjeta = @tarjeta,
      total_garantia = @garantia,
      total_otro = @otro,
      gasto_efectivo = @gasto_efectivo,
      gasto_transferencia = @gasto_transferencia,
      gasto_tarjeta = @gasto_tarjeta,
      gasto_garantia = @gasto_garantia,
      gasto_otro = @gasto_otro
     WHERE id = @id`
  ).run({
    id: cutId,
    efectivo: ingresos.EFECTIVO,
    transferencia: ingresos.TRANSFERENCIA,
    tarjeta: ingresos.TARJETA,
    garantia: ingresos.GARANTIA,
    otro: ingresos.OTRO,
    gasto_efectivo: gastos.EFECTIVO,
    gasto_transferencia: gastos.TRANSFERENCIA,
    gasto_tarjeta: gastos.TARJETA,
    gasto_garantia: gastos.GARANTIA,
    gasto_otro: gastos.OTRO,
  });
}

function getOrderPaidTotal(orderId) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE order_id = ?`
    )
    .get(orderId);
  return row?.total ?? 0;
}

function rowCut(r) {
  const totalIngresos =
    r.total_efectivo +
    r.total_transferencia +
    r.total_tarjeta +
    r.total_garantia +
    r.total_otro;
  const gastoEfectivo = r.gasto_efectivo ?? 0;
  const gastoTransferencia = r.gasto_transferencia ?? 0;
  const gastoTarjeta = r.gasto_tarjeta ?? 0;
  const gastoGarantia = r.gasto_garantia ?? 0;
  const gastoOtro = r.gasto_otro ?? 0;
  const totalGastos =
    gastoEfectivo + gastoTransferencia + gastoTarjeta + gastoGarantia + gastoOtro;
  return {
    id: r.id,
    openedAt: r.opened_at,
    closedAt: r.closed_at || null,
    cashStart: r.cash_start,
    cashEnd: r.cash_end ?? null,
    totalEfectivo: r.total_efectivo,
    totalTransferencia: r.total_transferencia,
    totalTarjeta: r.total_tarjeta,
    totalGarantia: r.total_garantia,
    totalOtro: r.total_otro,
    gastoEfectivo,
    gastoTransferencia,
    gastoTarjeta,
    gastoGarantia,
    gastoOtro,
    totalGastos,
    totalIngresos,
    totalNeto: Math.round((totalIngresos - totalGastos) * 100) / 100,
    expectedCashEnd:
      Math.round((r.cash_start + r.total_efectivo - gastoEfectivo) * 100) / 100,
    status: r.status,
    notes: r.notes,
  };
}

function rowPayment(r) {
  return {
    id: r.id,
    cutId: r.cut_id,
    orderId: r.order_id,
    orderFolio: r.order_folio ?? null,
    method: r.method,
    amount: r.amount,
    note: r.note,
    createdAt: r.created_at,
  };
}

function rowExpense(r) {
  return {
    id: r.id,
    cutId: r.cut_id,
    description: r.description,
    method: r.method,
    amount: r.amount,
    note: r.note,
    createdAt: r.created_at,
  };
}

export {
  db,
  rowClient,
  rowService,
  LINE_FLOW_BY_TYPE,
  ALL_LINE_STATUSES,
  initialLineStatus,
  nextLineStatus,
  canLineTransition,
  ORDER_STATUS,
  NEXT_STATUS,
  canTransition,
  aggregateOrderStatusFromLineStatuses,
  STATUS_RANK,
  SERVICE_UNITS,
  normalizeServiceUnit,
  GARMENT_COUNT_RESPONSIBLES,
  GARMENT_TYPES,
  GARMENT_TYPE_OTHER,
  normalizeGarmentCountResponsible,
  normalizeGarmentType,
  PAYMENT_METHODS,
  normalizePaymentMethod,
  getOpenCut,
  recalcCutTotals,
  getOrderPaidTotal,
  rowCut,
  rowPayment,
  rowExpense,
};
