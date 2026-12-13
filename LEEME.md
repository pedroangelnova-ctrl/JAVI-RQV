# RQS

1. Supabase: crea un proyecto, abre SQL Editor y ejecuta `schema.sql`.
2. Sube esta carpeta a un repositorio de GitHub.
3. Render: New > Web Service. Build: `npm install`. Start: `npm start`.
4. Variables de entorno en Render:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_KEY` (clave service_role o secret; no la publiques nunca)
   - `ADMIN_PASSWORD` (larga)
   - `SESSION_SECRET` (texto aleatorio largo)
5. App: `https://tu-app.onrender.com/` · Panel: `https://tu-app.onrender.com/admin`
6. cron-job.org: llama a `https://tu-app.onrender.com/health` cada 10 minutos.
7. Instalar: Android (Chrome) menú > Instalar app. iPhone (Safari) Compartir > Añadir a pantalla de inicio.
