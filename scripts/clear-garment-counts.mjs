/**
 * Borra todos los conteos de prendas (y sus líneas de detalle).
 * Uso: node scripts/clear-garment-counts.mjs
 */
import Database from "better-sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, "..", "data", "lavanderia.sqlite");

const db = new Database(dbPath);
const before = db.prepare("SELECT COUNT(*) AS c FROM line_garment_counts").get().c;
db.exec("DELETE FROM line_garment_count_items; DELETE FROM line_garment_counts;");
console.log(`Listo: se eliminaron ${before} conteo(s) de prendas.`);
db.close();
