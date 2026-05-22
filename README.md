# Lavandería OS

Órdenes de servicio para lavandería, tintorería y planchado. Backend Node.js + Express, frontend estático y base SQLite.

## Requisitos

- Node.js 20 o superior

## Desarrollo local (sin Docker)

```bash
npm install
npm start
```

Abre [http://localhost:3000](http://localhost:3000). La base de datos se crea en `data/lavanderia.sqlite`.

Otros scripts:

```bash
npm run dev                  # recarga al cambiar archivos
npm run clear-garment-counts # limpia conteos de prendas (mantenimiento)
```

## Docker (prueba local / producción)

La base SQLite **no va dentro de la imagen**: se guarda en la carpeta `data/` del host mediante un volumen.

### Requisitos

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows/Mac) o Docker Engine en Linux

### Arrancar

Desde la raíz del proyecto:

```bash
docker compose up -d --build
```

Abre [http://localhost:3000](http://localhost:3000).

### Comandos útiles

```bash
docker compose ps              # estado del contenedor
docker compose logs -f         # logs en vivo
docker compose restart         # reiniciar sin perder datos
docker compose down            # detener (data/ se conserva)
docker compose up -d --build   # reconstruir imagen tras cambios en código
```

### Persistencia y backups

- Los datos viven en `./data/lavanderia.sqlite` en tu máquina.
- Antes de actualizar la imagen, copia `data/` o el archivo `.sqlite`.
- No uses `docker compose down -v` a menos que quieras borrar volúmenes nombrados (este proyecto usa bind mount `./data`, que permanece en el host).

### Probar que los datos persisten

1. Crea una orden de prueba en la app.
2. Ejecuta `docker compose down` y luego `docker compose up -d`.
3. Verifica que la orden sigue visible.

### Si el puerto 3000 está ocupado

Detén `npm start` u otro proceso en ese puerto, o cambia en `docker-compose.yml` el mapeo, por ejemplo `"3001:3000"`, y abre [http://localhost:3001](http://localhost:3001).

### Solución de problemas

| Problema | Qué hacer |
|----------|-----------|
| Error al compilar `better-sqlite3` en build | Revisa que el `Dockerfile` incluya `python3`, `make` y `g++`. |
| App vacía tras cada arranque | Confirma el volumen `./data:/app/data` en `docker-compose.yml`. |
| Cambios en UI no se ven | `docker compose up -d --build` |
