# GSC Indexador

Script de Tampermonkey para pedir la indexación de URLs en Google Search Console sin perder la cuenta. Guarda una cola de URLs y un contador diario por cada propiedad.

**No pulsa nada por ti.** El script abre la inspección de cada URL y el botón «Solicitar indexación» lo pulsas tú. Automatizar ese clic va contra las condiciones de Google y pondría en riesgo la cuenta.

## Instalación

1. Instala [Tampermonkey](https://www.tampermonkey.net/) en Chrome.
2. Abre este enlace y pulsa «Instalar»:
   https://raw.githubusercontent.com/gdelacc/gsc-indexador/main/gsc-indexador.user.js
3. Las nuevas versiones se instalan solas.

## Uso

Entra en cualquier propiedad de Search Console. Abajo a la izquierda aparece el panel «Indexador», con la cola y el contador de esa propiedad. Cada web tiene los suyos.

1. **Llena la cola** de una de estas formas:
   - **Sitemap:** elige los días y pulsa el botón. Añade las URLs del sitemap que han cambiado en ese plazo y que no se han pedido desde su último cambio.
   - **Enlace de carga:** lo genera el proyecto después de publicar (ver abajo). Al abrirlo, las URLs entran en la cola de esa propiedad.
   - **Editar cola:** para pegar URLs a mano, una por línea.
2. Pulsa **Siguiente**. El script escribe la URL en el buscador de inspección.
3. Cuando cargue, pulsa **«Solicitar indexación»** en Google.
4. Al salir el mensaje de que se ha solicitado, el script la marca como hecha y suma uno al contador. Si no lo detecta, pulsa **Hecho**.

### Contador y cuota

- Google permite unas 10–12 peticiones al día por propiedad. No lo publica oficialmente y lo cambia sin avisar.
- El límite está en 10 por defecto. Haz clic en el número para cambiarlo.
- El contador vuelve a cero a medianoche de California, que es cuando Google reinicia la cuota: las 9:00 en España.
- Si Google muestra el aviso de cuota superada, la propiedad queda bloqueada hasta el día siguiente.

## Enlace de carga desde un proyecto

```bash
node bin/enlace.mjs sc-domain:midominio.es https://midominio.es/pagina-1/ https://midominio.es/pagina-2/
# o con las URLs por stdin, una por línea
cat urls.txt | node bin/enlace.mjs sc-domain:midominio.es
```

El comando genera un enlace a Search Console con las URLs detrás de `#gsci=`. Lo que va detrás de `#` no sale del navegador: ni Google ni ningún servidor lo recibe. Las URLs que no son de esa propiedad se descartan.

Para propiedades por prefijo de URL, usa la URL como propiedad: `https://midominio.es/`.

## Privacidad

Todo se guarda en el almacenamiento local de Tampermonkey de tu navegador. El script solo descarga el `robots.txt` y el sitemap de la web que estás viendo.
