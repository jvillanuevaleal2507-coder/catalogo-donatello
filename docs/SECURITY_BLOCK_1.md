# Analítica del catálogo — preparación de seguridad

Esta rama no activa ni modifica Supabase en producción. Separa la preparación,
el cambio de cliente y el cierre de la escritura directa. No usa servicios de pago.

1. En PostgreSQL descartable ejecutar las pruebas SQL y revisar el asesor en
   un entorno Supabase aislado. La prueba de CI usa sólo datos ficticios.
2. En Vercel Preview, usar credenciales de un proyecto de pruebas separado;
   no reutilizar las credenciales de producción. Variables sólo del servidor:
   `DONATELLO_ANALYTICS_URL`, `DONATELLO_ANALYTICS_SERVICE_KEY`,
   `DONATELLO_ANALYTICS_HMAC_SECRET` (generar secret aleatorio fuerte) y
   `DONATELLO_ANALYTICS_ENABLED=true`. No utilizar prefijo VITE_. Sin esas
   configuraciones el endpoint no escribe. El cliente nunca vuelve a insertar
   directamente. La función no se expone a anon/authenticated.
3. Tras autorización de producción, aplicar el script preparado
   `supabase/staged/catalog_analytics_prepare.sql` y configurar sólo Production.
   Mantener el cliente antiguo hasta probar el endpoint en el entorno aislado.
4. Publicar el cliente y verificar catálogo, visitas, favoritos, búsqueda
   (sólo categorías), WhatsApp y analítica, sin tocar inventario ni ventas.
5. Cuando el cliente nuevo funcione y se haya contemplado caché/versiones viejas,
   ejecutar `catalog_analytics_cutover.sql`; verificar que anon y authenticated
   no tengan INSERT ni a nivel de tabla ni columna, y que el administrador
   conserve SELECT. Nunca ejecutar cutover antes del canal nuevo.
6. Reversión si se autoriza: revertir versión del cliente y abrir temporalmente
   el acceso anterior usando `catalog_analytics_rollback.sql`. Esta última
   reintroduce la exposición; priorizar recuperar el endpoint sin abrirla.
7. Monitorear 429/503, volumen de eventos y latencia; ajustar cuotas tras medir.
   Límites de partida: 40/min y 300/día por IP pseudonimizada, más 240/min y
   10,000/día por entorno. No son un WAF ni garantizan impedir toda automatización.
   Vercel proporciona la IP; revisar si se configura un proxy confiable antes
   de habilitar el endpoint. No se almacenan IP ni texto libre del visitante.
   El endpoint deriva producto y categorías a partir de datos canónicos.

Fuera de alcance: cambiar permisos productivos ahora, habilitar CAPTCHA,
rotar claves reales o manipular datos operativos.
