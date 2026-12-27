// Helpers de proceso y agente SSH, sin dependencias de GNOME Shell.
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 AlvaroEng98
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');

export const SSH_DIR = GLib.build_filenamev([GLib.get_home_dir(), '.ssh']);

const AGENT_SOCK = GLib.build_filenamev([
    GLib.get_user_runtime_dir(), 'ssh-agent.socket',
]);

export async function run(argv, extraEnv = {}) {
    let env = GLib.get_environ();
    env = GLib.environ_setenv(env, 'SSH_AUTH_SOCK', AGENT_SOCK, true);
    for (const [key, value] of Object.entries(extraEnv))
        env = GLib.environ_setenv(env, key, value, true);

    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
    });
    launcher.set_environ(env);
    const proc = launcher.spawnv(argv);
    const [stdout, stderr] = await proc.communicate_utf8_async(null, null);
    return {ok: proc.get_successful(), stdout: stdout ?? '', stderr: stderr ?? ''};
}

export async function loadedFingerprints() {
    const result = await run(['ssh-add', '-l']);
    const fingerprints = new Set();
    if (!result.ok)
        return fingerprints;

    for (const line of result.stdout.split('\n')) {
        const match = line.match(/^\d+\s+(\S+)/);
        if (match)
            fingerprints.add(match[1]);
    }
    return fingerprints;
}

export async function fingerprint(file) {
    const publicKey = GLib.build_filenamev([SSH_DIR, `${file}.pub`]);
    const result = await run(['ssh-keygen', '-lf', publicKey]);
    return result.ok ? result.stdout.trim().split(/\s+/)[1] ?? null : null;
}

export async function askPassphrase(keyName, retry = false) {
    const title = retry
        ? `Passphrase incorrecta — ${keyName}`
        : `Passphrase: ${keyName}`;
    const result = await run(['zenity', '--password', `--title=${title}`]);
    if (!result.ok)
        return null;
    return result.stdout.replace(/\r?\n$/, '');
}

export async function chooseFile(save) {
    const args = ['zenity', '--file-selection'];
    if (save) {
        args.push('--save', '--confirm-overwrite',
            `--filename=${GLib.build_filenamev([GLib.get_home_dir(), 'ssh-keys-config.json'])}`);
    } else {
        args.push('--title=Importar configuración SSH');
    }
    const result = await run(args);
    return result.ok ? result.stdout.trim() : null;
}
