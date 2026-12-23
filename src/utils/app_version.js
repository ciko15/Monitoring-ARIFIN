'use strict';

/**
 * Informasi versi aplikasi cabang + riwayat perubahan dari CHANGELOG.md.
 * Dipakai heartbeat EMS, sinkronisasi pusat, dan /health agar pusat selalu
 * mengetahui versi cabang beserta perubahan yang dibawa.
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '../..');

function formatVersion(version) {
    const v = String(version || '0.0.0').trim();
    return v.startsWith('v') ? v : `v${v}`;
}

function getPackageVersion() {
    try {
        const pkgPath = path.join(ROOT_DIR, 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg && pkg.version) return String(pkg.version);
    } catch (e) {
        console.warn('[Version] Gagal membaca package.json:', e.message);
    }
    return '0.0.0';
}

function getAppVersion() {
    if (process.env.APP_VERSION) return String(process.env.APP_VERSION);
    return formatVersion(getPackageVersion());
}

function cleanMarkdownText(text) {
    return String(text || '')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseChangelog(markdown) {
    const lines = String(markdown || '').split(/\r?\n/);
    const versions = [];
    let current = null;
    let currentSection = null;
    let currentBullet = null;

    const pushBullet = () => {
        if (!current || currentBullet === null) return;
        const text = cleanMarkdownText(currentBullet);
        if (text) current.changes.push(text);
        currentBullet = null;
    };

    for (const line of lines) {
        const heading = line.match(/^##\s+v?([0-9][0-9A-Za-z.\-]*)\s*(?:[-—–]\s*(.+))?$/);
        if (heading) {
            pushBullet();
            const versionNumber = heading[1];
            const date = heading[2] ? heading[2].trim() : null;
            current = {
                version: `v${versionNumber}`,
                version_number: versionNumber,
                date,
                sections: [],
                changes: []
            };
            versions.push(current);
            currentSection = null;
            continue;
        }

        if (!current) continue;

        const sectionHeading = line.match(/^###\s+(.+)$/);
        if (sectionHeading) {
            pushBullet();
            currentSection = cleanMarkdownText(sectionHeading[1]);
            current.sections.push(currentSection);
            continue;
        }

        const bullet = line.match(/^\s*-\s+(.+)$/);
        if (bullet) {
            pushBullet();
            currentBullet = bullet[1];
            continue;
        }

        if (/^\s+\S/.test(line) && currentBullet !== null) {
            currentBullet += ' ' + line.trim();
            continue;
        }

        if (/^#{1,6}\s/.test(line) || line.trim() === '') {
            pushBullet();
        }
    }
    pushBullet();

    return versions;
}

function getVersionHistory() {
    try {
        const changelogPath = path.join(ROOT_DIR, 'CHANGELOG.md');
        if (!fs.existsSync(changelogPath)) return [];
        return parseChangelog(fs.readFileSync(changelogPath, 'utf8'));
    } catch (e) {
        console.warn('[Version] Gagal membaca CHANGELOG.md:', e.message);
        return [];
    }
}

function getVersionInfo() {
    const versionNumber = getPackageVersion();
    const history = getVersionHistory();
    const current = history.find(item => item.version_number === versionNumber)
        || history[0]
        || null;
    return {
        app_version: getAppVersion(),
        app_version_number: versionNumber,
        version_released_at: current ? current.date : null,
        version_changes: current ? current.changes : [],
        version_history: history
    };
}

module.exports = {
    getAppVersion,
    getPackageVersion,
    getVersionHistory,
    getVersionInfo,
    parseChangelog,
    formatVersion
};
