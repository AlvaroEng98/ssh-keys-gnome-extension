// SSH Keys: indicador para ver, desbloquear, bloquear y respaldar la configuración SSH.
// Usa el agente OpenSSH en $XDG_RUNTIME_DIR/ssh-agent.socket. GNOME Shell 50, Fedora 44.
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 AlvaroEng98
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {SshKeysIndicator} from './indicator.js';

export default class SshKeysExtension extends Extension {
    enable() {
        this._indicator = new SshKeysIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator.destroy();
        this._indicator = null;
    }
}
