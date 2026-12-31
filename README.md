# SSH Keys

Extensión de GNOME Shell para ver, desbloquear, bloquear y respaldar la configuración de llaves SSH desde la barra superior.

UUID: `ssh-keys@alvaroeng98`

## Requisitos

- GNOME Shell 50 (probado en Fedora 44)
- `ssh-add` y `ssh-keygen`
- `zenity` (passphrase y selector de archivos)
- Un agente SSH escuchando en `$XDG_RUNTIME_DIR/ssh-agent.socket`

Las llaves privadas deben existir en `~/.ssh/` con su `.pub` correspondiente.

## Qué hace

El indicador en la barra muestra cada llave como **cargada** o **bloqueada**. El icono cambia cuando hay al menos una llave en el agente.

Las llaves se descubren automáticamente de `~/.ssh/config`: cada `IdentityFile` de un bloque `Host` aparece en el menú. Así, al rotar una llave basta con generar el par nuevo y actualizar el `IdentityFile` en `~/.ssh/config`; no hay que tocar la configuración de la extensión.

Desde el menú puedes:

- Pulsar una llave para cargarla o quitarla del agente
- **Desbloquear todas** (pide passphrase por cada llave que no esté cargada)
- **Bloquear todas** (`ssh-add -D`)
- **Exportar configuración** a un JSON
- **Importar configuración** desde un JSON

No copia ni mueve archivos de `~/.ssh`. Solo gestiona qué llaves están en el agente y qué lista se muestra en el menú.

## Instalación

Clona o copia el directorio de la extensión en:

```text
~/.local/share/gnome-shell/extensions/ssh-keys@alvaroeng98/
```

Compila el esquema de GSettings:

```bash
glib-compile-schemas ~/.local/share/gnome-shell/extensions/ssh-keys@alvaroeng98/schemas
```

Reinicia GNOME Shell (en Wayland, cierra sesión) y activa la extensión:

```bash
gnome-extensions enable ssh-keys@alvaroeng98
```

## Configuración de llaves

La fuente principal es `~/.ssh/config`: se leen los `IdentityFile` de cada bloque `Host` (incluidos los archivos de `Include`, con comodines), se deduplican por archivo y se ignora lo que no apunte a un par existente dentro de `~/.ssh/`. La etiqueta del menú es el alias o alias del `Host` (p. ej. `digital, odoo, …`; los patrones con `*`, `?` o `!` no se usan como etiqueta).

GSettings (`org.gnome.shell.extensions.ssh-keys-manager`, clave `keys`) se conserva como complemento: un JSON de entre 1 y 20 entradas con:

| Campo  | Descripción |
|--------|-------------|
| `name` | Etiqueta del menú |
| `file` | Nombre del archivo en `~/.ssh/` (sin ruta; no se permiten `/`, `\` ni `.` / `..`) |

Su comportamiento:

- Si `file` coincide con una llave descubierta en `~/.ssh/config`, `name` sustituye a la etiqueta automática (p. ej. `Servidores` para la llave compartida por varios hosts).
- Si `file` no aparece en `~/.ssh/config`, se muestra como llave adicional (útil para la llave de firma de commits de Git).
- Las entradas cuyo archivo o `.pub` no existe en `~/.ssh/` se omiten.

Valores predeterminados:

```json
[
  {"name": "GitHub", "file": "id_ed25519"},
  {"name": "Servidores", "file": "id_ed25519_servers"},
  {"name": "Firma de commits", "file": "id_ed25519_signing"}
]
```

Si el valor en GSettings es inválido, la extensión usa esa lista por defecto.

Las llaves de `~/.ssh/config` que no estén en `keys` usan la etiqueta derivada de sus alias de `Host`; para renombrarlas basta con añadirlas a `keys` (o usar **Importar configuración**).

### Rotación de llaves

1. Genera el par nuevo en `~/.ssh/`.
2. Cambia el `IdentityFile` en `~/.ssh/config` al archivo nuevo.
3. Abre el menú de la extensión: la llave nueva aparece como bloqueada y la vieja deja de listarse (si el archivo viejo sigue existiendo y estaba en `keys`, aparecerá como llave adicional hasta borrarlo del disco o de `keys`).
4. Desbloquea la nueva con su passphrase.

### Exportar / importar

El JSON de respaldo tiene esta forma:

```json
{
  "version": 1,
  "keys": [
    {"name": "GitHub", "file": "id_ed25519"}
  ]
}
```

Ese archivo solo contiene nombres y archivos, no las llaves ni las passphrases.

## Cómo desbloquea una llave

1. Pide la passphrase con Zenity.
2. Llama a `ssh-add` con `SSH_ASKPASS` apuntando a `unlock-askpass.js`.
3. El script imprime la passphrase que llegó por entorno (solo en memoria, no se escribe a disco).

Si la passphrase es incorrecta, avisa y vuelve a pedirla para la misma llave; al cancelar el diálogo se omite esa llave y se continúa con las demás.

El agente usado es siempre `$XDG_RUNTIME_DIR/ssh-agent.socket`, no el de GCR/gnome-keyring salvo que sea el mismo socket.

## Estructura

```text
extension.js          Entrada de la extensión: enable/disable
indicator.js          Indicador, menú y export/import
ssh.js                Helpers de agente y procesos SSH
unlock-askpass.js     Helper de SSH_ASKPASS
metadata.json         Metadatos de la extensión
schemas/              GSettings
```

## Licencia

[GPL-3.0-or-later](LICENSE). Puedes usarla, modificarla y redistribuirla bajo los términos de la GNU GPL versión 3 o cualquier versión posterior.

El texto completo está en `LICENSE`. Repositorio: https://github.com/AlvaroEng98/ssh-keys-gnome-extension
