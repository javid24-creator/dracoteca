# Seguridad

## Cómo está protegido

Dracoteca es una app **local**: un servidor que corre en tu equipo y una
interfaz en tu navegador.

- El servidor **solo escucha en `127.0.0.1`**: nadie de tu red ni de internet
  puede conectarse a él.
- Comprueba las cabeceras `Host` y `Origin` de cada petición. Así otra web
  abierta en tu navegador no puede leer ni borrar tu biblioteca (protección
  contra *DNS rebinding* y peticiones entre sitios).
- Solo sirve los ficheros de la interfaz, desde una lista blanca. `config.json`,
  `data/`, `gt/` y el `server.py` de las extensiones nunca son accesibles por HTTP.
- La interfaz lleva una **Content-Security-Policy** estricta: sin scripts
  incrustados, y el navegador solo puede conectar con el servidor local.
- Las claves (IGDB, Steam, OpenXBL, NPSSO de PlayStation) se guardan en
  `config.json` y **nunca se envían al navegador**.

## Lo que depende de ti

- **No compartas** `config.json` ni tu NPSSO de PlayStation. El NPSSO da
  acceso a tu sesión de PlayStation, no solo a tus trofeos. Si crees que se ha
  filtrado, cierra sesión en todos los dispositivos desde tu cuenta de Sony.
- `config.json` se guarda **en texto plano**. Si otras personas usan tu equipo
  con tu misma cuenta, pueden leerlo.
- Instala solo **extensiones locales** que hayas escrito tú o hayas leído
  enteras: se ejecutan con los mismos permisos que la app.

## Informar de una vulnerabilidad

Si encuentras un fallo de seguridad, **no abras un issue público**. Usa
**Security → Report a vulnerability** en la página del repositorio en GitHub
(aviso privado; hay que activarlo en **Settings → Code security** del repositorio). Incluye los pasos para reproducirlo y la versión (sale abajo
en el menú lateral). Responderé lo antes posible.
