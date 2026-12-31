// Indicador SSH Keys en la barra superior: menú de llaves y export/import.
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 AlvaroEng98
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as ssh from './ssh.js';
import {ASKPASS_HELPER} from './unlock-askpass.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');

const DEFAULT_KEYS = [
    {name: 'GitHub', file: 'id_ed25519'},
    {name: 'Servidores', file: 'id_ed25519_servers'},
    {name: 'Firma de commits', file: 'id_ed25519_signing'},
];

function parseKeys(value) {
    const keys = JSON.parse(value);
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > 20)
        throw new Error('La configuración debe contener entre 1 y 20 llaves.');

    for (const key of keys) {
        if (!key || typeof key.name !== 'string' || !key.name.trim())
            throw new Error('Cada llave debe tener un nombre.');
        if (typeof key.file !== 'string' || !key.file.trim() ||
            key.file.includes('/') || key.file.includes('\\') || key.file === '.' || key.file === '..')
            throw new Error(`Nombre de archivo no válido: ${key.file}`);
    }
    return keys.map(key => ({name: key.name.trim(), file: key.file.trim()}));
}

export const SshKeysIndicator = GObject.registerClass(
class SshKeysIndicator extends PanelMenu.Button {
    constructor(extension) {
        super(0.0, 'SSH Keys');
        this._extension = extension;
        this._settings = extension.getSettings();
        this._busy = false;

        this._icon = new St.Icon({
            icon_name: 'dialog-password-symbolic',
            style_class: 'system-status-icon',
        });
        this.add_child(this._icon);

        this._keysSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._keysSection);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const unlockAll = new PopupMenu.PopupMenuItem('Desbloquear todas');
        unlockAll.connect('activate', () => this._unlockAll());
        this.menu.addMenuItem(unlockAll);

        const lockAll = new PopupMenu.PopupMenuItem('Bloquear todas');
        lockAll.connect('activate', () => this._lockAll());
        this.menu.addMenuItem(lockAll);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const exportItem = new PopupMenu.PopupMenuItem('Exportar configuración');
        exportItem.connect('activate', () => this._exportConfiguration());
        this.menu.addMenuItem(exportItem);

        const importItem = new PopupMenu.PopupMenuItem('Importar configuración');
        importItem.connect('activate', () => this._importConfiguration());
        this.menu.addMenuItem(importItem);

        this._menuOpenId = this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this.refresh();
        });
    }

    destroy() {
        if (this._menuOpenId) {
            this.menu.disconnect(this._menuOpenId);
            this._menuOpenId = 0;
        }
        super.destroy();
    }

    _readConfiguredKeys() {
        try {
            return parseKeys(this._settings.get_string('keys'));
        } catch (error) {
            logError(error, 'ssh-keys: configuración inválida; usando valores predeterminados');
            return DEFAULT_KEYS;
        }
    }

    _saveConfiguredKeys(keys) {
        this._settings.set_string('keys', JSON.stringify(keys));
    }

    async refresh() {
        try {
            const keys = await ssh.resolveKeys(this._readConfiguredKeys());
            const loaded = await ssh.loadedFingerprints();
            this._keysSection.removeAll();
            let loadedCount = 0;

            if (keys.length === 0) {
                const empty = new PopupMenu.PopupMenuItem('Sin llaves SSH configuradas');
                empty.setSensitive(false);
                this._keysSection.addMenuItem(empty);
            }

            for (const key of keys) {
                const keyFingerprint = await ssh.fingerprint(key.file);
                const isLoaded = keyFingerprint !== null && loaded.has(keyFingerprint);
                if (isLoaded)
                    loadedCount++;

                const item = new PopupMenu.PopupMenuItem(
                    `${key.name}  —  ${isLoaded ? 'cargada' : 'bloqueada'}`);
                item.connect('activate', () => this._toggleKey(key));
                this._keysSection.addMenuItem(item);
            }

            this._icon.icon_name = loadedCount > 0
                ? 'channel-secure-symbolic'
                : 'dialog-password-symbolic';
        } catch (error) {
            logError(error, 'ssh-keys: refresh');
        }
    }

    async _toggleKey(key) {
        if (this._busy)
            return;

        try {
            const loaded = await ssh.loadedFingerprints();
            const keyFingerprint = await ssh.fingerprint(key.file);
            if (!keyFingerprint || !loaded.has(keyFingerprint)) {
                await this._unlockKeys([key]);
                return;
            }

            this._busy = true;
            const result = await ssh.run([
                'ssh-add', '-d',
                GLib.build_filenamev([ssh.SSH_DIR, `${key.file}.pub`]),
            ]);
            if (!result.ok)
                Main.notify('SSH Keys', `No se pudo bloquear ${key.name}: ${result.stderr.trim()}`);
        } catch (error) {
            Main.notify('SSH Keys', `Error: ${error.message}`);
        } finally {
            this._busy = false;
            await this.refresh();
        }
    }

    async _unlockKeys(keys) {
        if (this._busy)
            return;
        this._busy = true;
        try {
            const loaded = await ssh.loadedFingerprints();
            for (const key of keys) {
                const keyFingerprint = await ssh.fingerprint(key.file);
                if (keyFingerprint && loaded.has(keyFingerprint))
                    continue;

                let retry = false;
                while (true) {
                    const passphrase = await ssh.askPassphrase(key.name, retry);
                    if (passphrase === null)
                        break;

                    const marker = GLib.build_filenamev([
                        GLib.get_user_runtime_dir(),
                        `ssh-keys-askpass-${GLib.uuid_string_random()}`,
                    ]);
                    let result;
                    let askpassUsed = false;
                    try {
                        result = await ssh.run(
                            ['ssh-add', GLib.build_filenamev([ssh.SSH_DIR, key.file])],
                            {
                                SSH_ASKPASS: GLib.build_filenamev([this._extension.path, ASKPASS_HELPER]),
                                SSH_ASKPASS_REQUIRE: 'force',
                                SSH_KEY_PASSPHRASE: passphrase,
                                SSH_KEY_ASKPASS_MARKER: marker,
                            });
                        askpassUsed = GLib.file_test(marker, GLib.FileTest.EXISTS);
                    } finally {
                        try {
                            GLib.unlink(marker);
                        } catch (error) {
                            // El marcador puede no existir si ssh-add no invocó askpass.
                        }
                    }

                    if (result.ok)
                        break;

                    if (!askpassUsed) {
                        const detail = result.stderr.trim() || 'error desconocido';
                        Main.notify('SSH Keys', `No se pudo desbloquear ${key.name}: ${detail}`);
                        break;
                    }

                    Main.notify('SSH Keys', `Passphrase incorrecta para ${key.name}. Inténtalo de nuevo.`);
                    retry = true;
                }
            }
        } catch (error) {
            Main.notify('SSH Keys', `Error: ${error.message}`);
        } finally {
            this._busy = false;
            await this.refresh();
        }
    }

    async _unlockAll() {
        try {
            await this._unlockKeys(await ssh.resolveKeys(this._readConfiguredKeys()));
        } catch (error) {
            Main.notify('SSH Keys', `Error: ${error.message}`);
        }
    }

    async _lockAll() {
        const result = await ssh.run(['ssh-add', '-D']);
        Main.notify('SSH Keys', result.ok ? 'Llaves bloqueadas' : `Error: ${result.stderr.trim()}`);
        await this.refresh();
    }

    async _exportConfiguration() {
        try {
            const path = await ssh.chooseFile(true);
            if (!path)
                return;

            const configuration = {
                version: 1,
                keys: this._readConfiguredKeys(),
            };
            const json = `${JSON.stringify(configuration, null, 2)}\n`;
            const bytes = new GLib.Bytes(new TextEncoder().encode(json));
            await Gio.File.new_for_path(path).replace_contents_bytes_async(
                bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            Main.notify('SSH Keys', `Configuración exportada en ${path}`);
        } catch (error) {
            Main.notify('SSH Keys', `No se pudo exportar: ${error.message}`);
        }
    }

    async _importConfiguration() {
        try {
            const path = await ssh.chooseFile(false);
            if (!path)
                return;

            const [contents] = await Gio.File.new_for_path(path).load_contents_async(null);
            const configuration = JSON.parse(new TextDecoder().decode(contents));
            if (configuration.version !== 1)
                throw new Error('Versión de configuración no compatible.');

            const keys = parseKeys(JSON.stringify(configuration.keys));
            this._saveConfiguredKeys(keys);
            await this.refresh();
            Main.notify('SSH Keys', `Configuración importada desde ${path}`);
        } catch (error) {
            Main.notify('SSH Keys', `No se pudo importar: ${error.message}`);
        }
    }
});
