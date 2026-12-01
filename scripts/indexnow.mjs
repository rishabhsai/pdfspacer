import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
    const keyFiles = readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isFile() && /^[0-9a-f]{32}\.txt$/.test(entry.name));
    if (keyFiles.length !== 1) throw new Error(`Expected one public IndexNow key file at ${root}; found ${keyFiles.length}.`);
    const key = keyFiles[0].name.slice(0, -4);
    const host = 'www.pdfspacer.com';
    const keyLocation = `https://${host}/${key}.txt`;
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const urls = args.filter(arg => arg !== '--dry-run');
    const sitemap = readFileSync(join(root, 'sitemap.xml'), 'utf8');
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const sitemapUrls = [...sitemap.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map(match =>
        match[1].replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, entity) => {
            if (!entity.startsWith('#')) return entities[entity.toLowerCase()];
            return String.fromCodePoint(entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
        })
    );
    const urlList = urls.length ? urls : sitemapUrls;
    if (!urlList.length) throw new Error('No URLs found in sitemap.xml.');
    for (const value of urlList) {
        const url = new URL(value);
        if (url.origin !== `https://${host}`) throw new Error(`URL must belong to https://${host}: ${value}`);
    }
    const payload = { host, key, keyLocation, urlList };
    if (dryRun) {
        console.log(JSON.stringify(payload, null, 4));
        return;
    }

    const verification = await fetch(keyLocation, { signal: AbortSignal.timeout(20000) });
    if (!verification.ok) throw new Error(`IndexNow key verification failed at ${keyLocation}: HTTP ${verification.status}. Deploy the key file before submitting.`);
    if ((await verification.text()).trim() !== key) throw new Error(`IndexNow key verification failed at ${keyLocation}: body does not match the key. Deploy the key file before submitting.`);

    const response = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000)
    });
    if (response.status !== 200 && response.status !== 202) throw new Error(`IndexNow rejected submission (status ${response.status}): ${await response.text()}`);
    console.log(`IndexNow accepted ${urlList.length} URLs (status ${response.status})`);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
