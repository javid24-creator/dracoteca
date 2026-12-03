"""Dracoteca — paquete del servidor local.

Módulos:
  config      constantes, rutas y credenciales (config.json)
  log         logging con marca de tiempo
  matching    limpieza de nombres y puntuación de coincidencias
  storage     lectura/escritura atómica de userdata.json + backups
  translate   traducción EN→ES con caché persistente
  igdb        cliente de la API de IGDB (token + queries)
  covers      descarga y normalización de portadas
  hltb        cliente de HowLongToBeat
  extensions  extensiones locales opcionales (carpeta extensions/)
  server      handler HTTP y arranque
"""

__version__ = '1.0.0'
