# Compatibilidad ARM de Tenisshore

## Problema observado

La APK 0.1.2 se construía únicamente con `-PreactNativeArchitectures=arm64-v8a`. Un usuario informó que no podía instalarla en un Redmi 10A, modelo 220233L2C, con Android 11. La captura también mostraba solamente 422 MB de almacenamiento libre.

Existe [firmware público del mismo modelo](https://github.com/obedtech0/redmi_dandelion_dump/blob/36bf35431d9c5fa980d89a67ed64d7267673d14c/system/system/build.prop) que declara `ro.product.cpu.abilist=armeabi-v7a,armeabi` y `ro.product.cpu.abilist64=` vacío. Es evidencia de que ese modelo puede usar aplicaciones de 32 bits aunque el Helio G25 soporte 64 bits. Ese volcado es de otra revisión/región; no es una lectura directa del teléfono del usuario y no confirma por sí solo el motivo concreto del fallo de instalación.

## Corrección

- Versión 0.1.3 / versionCode 4, construida desde development en fix/android-arm32-compat y propuesta por PR a development.
- Un mismo APK ARM con `armeabi-v7a` y `arm64-v8a`. No se promete compatibilidad con x86 ni Android anterior a API 24.
- El empaquetado impide etiquetar un APK ARM64 solo como universal: exige React Native y las bibliotecas de runtime para ambas arquitecturas, verifica clase y máquina de los binarios ELF y exige JavaScript integrado. Las bibliotecas presentes en ARM64 también deben existir en ARM32.
- Los nombres de APK, ZIP y checksum incluyen la versión. El workflow mantiene contents: read y guarda un artefacto de prueba, sin publicación automática de Releases.

## Verificación y límites

Cinco regresiones con archivos ZIP/ELF sintéticos verifican que se rechacen ARM64 solo, binarios con etiqueta equivocada, runtime ARM32 incompleto y APK sin JavaScript. La aceptación se completa con la compilación real para ambos ABI, firma válida y comprobación del contenido del APK antes de subirlo.

Todavía se necesita intentar la instalación en el teléfono, después de liberar almacenamiento suficiente. No se afirma que la RAM o el nombre comercial del procesador prueben la arquitectura del Android instalado.
