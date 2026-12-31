// Helpers de proceso y agente SSH, sin dependencias de GNOME Shell.
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 AlvaroEng98
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async', 'enumerate_children_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async', 'next_files_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'close_async', 'close_finish');

export const SSH_DIR = GLib.build_filenamev([GLib.get_home_dir(), '.ssh']);
export const SSH_CONFIG = GLib.build_filenamev([SSH_DIR, 'config']);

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

function expandHome(value) {
    if (value === '~')
        return GLib.get_home_dir();
    if (value.startsWith('~/'))
        return GLib.build_filenamev([GLib.get_home_dir(), value.slice(2)]);
    return value;
}

function sshKeyName(path) {
    if (path.includes('%'))
        return null;
    const canonical = GLib.canonicalize_filename(expandHome(path), SSH_DIR);
    const prefix = `${SSH_DIR}/`;
    if (!canonical.startsWith(prefix))
        return null;
    return canonical.slice(prefix.length);
}

function stripComment(line) {
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (quoted) {
            if (char === '\\')
                i++;
            else if (char === '"')
                quoted = false;
        } else if (char === '"') {
            quoted = true;
        } else if (char === '#') {
            return line.slice(0, i);
        }
    }
    return line;
}

function tokenize(value) {
    const tokens = [];
    let current = '';
    let quoted = false;
    let hasContent = false;

    for (let i = 0; i < value.length; i++) {
        const char = value[i];
        if (quoted) {
            if (char === '\\' && i + 1 < value.length) {
                current += value[++i];
                hasContent = true;
            } else if (char === '"') {
                quoted = false;
            } else {
                current += char;
                hasContent = true;
            }
        } else if (char === '"') {
            quoted = true;
            hasContent = true;
        } else if (/\s/.test(char)) {
            if (hasContent) {
                tokens.push(current);
                current = '';
                hasContent = false;
            }
        } else {
            current += char;
            hasContent = true;
        }
    }
    if (hasContent)
        tokens.push(current);
    return tokens;
}

export function parseSshConfig(text) {
    const keys = [];
    const includes = [];
    let hosts = [];
    let files = [];

    const flush = () => {
        for (const file of files) {
            let entry = keys.find(key => key.file === file);
            if (!entry) {
                entry = {file, hosts: []};
                keys.push(entry);
            }
            for (const host of hosts) {
                if (!entry.hosts.includes(host))
                    entry.hosts.push(host);
            }
        }
        hosts = [];
        files = [];
    };

    for (const rawLine of text.split(/\r?\n/)) {
        const line = stripComment(rawLine).trim();
        if (!line)
            continue;
        const match = line.match(/^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.*)$/);
        if (!match)
            continue;

        const keyword = match[1].toLowerCase();
        const value = match[2].trim();

        if (keyword === 'host') {
            flush();
            const aliases = tokenize(value)
                .filter(alias => alias && !alias.includes('*') && !alias.includes('?') && !alias.includes('!'));
            if (aliases.length > 0)
                hosts = aliases;
        } else if (keyword === 'identityfile') {
            if (hosts.length === 0)
                continue;
            const [path] = tokenize(value);
            const file = path ? sshKeyName(path) : null;
            if (file && !files.includes(file))
                files.push(file);
        } else if (keyword === 'include') {
            includes.push(...tokenize(value));
        }
    }
    flush();
    return {keys, includes};
}

async function readTextFile(path) {
    try {
        const [bytes] = await Gio.File.new_for_path(path).load_contents_async(null);
        return new TextDecoder().decode(bytes);
    } catch (error) {
        return null;
    }
}

async function expandInclude(pattern) {
    const absolute = GLib.canonicalize_filename(expandHome(pattern), SSH_DIR);
    const hasGlob = absolute.includes('*') || absolute.includes('?') || absolute.includes('[');
    if (!hasGlob)
        return [absolute];

    const dir = GLib.path_get_dirname(absolute);
    const mask = GLib.path_get_basename(absolute);
    const matches = [];
    try {
        const enumerator = await Gio.File.new_for_path(dir).enumerate_children_async(
            'standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
        try {
            let infos;
            while ((infos = await enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, null)).length > 0) {
                for (const info of infos) {
                    const name = info.get_name();
                    if (GLib.pattern_match_simple(mask, name))
                        matches.push(GLib.build_filenamev([dir, name]));
                }
            }
        } finally {
            await enumerator.close_async(GLib.PRIORITY_DEFAULT, null);
        }
    } catch (error) {
        return [];
    }
    return matches.sort();
}

export async function discoverSshConfigKeys(configPath = SSH_CONFIG) {
    const keys = [];
    const visited = new Set();

    const merge = parsedKeys => {
        for (const item of parsedKeys) {
            let entry = keys.find(key => key.file === item.file);
            if (!entry) {
                entry = {file: item.file, hosts: []};
                keys.push(entry);
            }
            for (const host of item.hosts) {
                if (!entry.hosts.includes(host))
                    entry.hosts.push(host);
            }
        }
    };

    const visit = async (path, depth) => {
        const canonical = GLib.canonicalize_filename(path, GLib.get_current_dir());
        if (depth > 8 || visited.has(canonical))
            return;
        visited.add(canonical);

        const text = await readTextFile(canonical);
        if (text === null)
            return;

        const parsed = parseSshConfig(text);
        merge(parsed.keys);
        for (const include of parsed.includes) {
            for (const target of await expandInclude(include))
                await visit(target, depth + 1);
        }
    };

    await visit(configPath, 0);
    return keys;
}

async function fileExists(path) {
    try {
        await Gio.File.new_for_path(path).query_info_async(
            'standard::type', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
        return true;
    } catch (error) {
        return false;
    }
}

async function hasKeyPair(file) {
    const privatePath = GLib.build_filenamev([SSH_DIR, file]);
    return await fileExists(privatePath) && await fileExists(`${privatePath}.pub`);
}

export async function resolveKeys(configured, configPath = SSH_CONFIG) {
    const discovered = await discoverSshConfigKeys(configPath);
    const configuredByFile = new Map(configured.map(key => [key.file, key]));
    const discoveredFiles = new Set(discovered.map(item => item.file));
    const resolved = [];

    for (const item of discovered) {
        if (!await hasKeyPair(item.file))
            continue;
        const override = configuredByFile.get(item.file);
        const label = override
            ? override.name
            : item.hosts.length > 0 ? item.hosts.join(', ') : item.file;
        resolved.push({name: label, file: item.file});
    }

    for (const key of configured) {
        if (discoveredFiles.has(key.file) || !await hasKeyPair(key.file))
            continue;
        resolved.push(key);
    }

    return resolved;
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
