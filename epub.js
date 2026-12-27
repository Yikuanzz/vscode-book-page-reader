'use strict';

const path = require('node:path').posix;
const { inflateRawSync } = require('node:zlib');

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_MARKUP_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_PAGES = 20000;
const imageMimeByExtension = new Map([
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.gif', 'image/gif'],
    ['.webp', 'image/webp'],
    ['.bmp', 'image/bmp'],
    ['.avif', 'image/avif'],
]);

function indexZip(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length > MAX_ARCHIVE_BYTES) {
        throw new Error('这个阅读器只接受不超过 256 MB 的电子书压缩包。');
    }

    let end = buffer.length - 22;
    const earliest = Math.max(0, end - 0xffff);
    for (; end >= earliest; end -= 1) {
        if (buffer.readUInt32LE(end) === 0x06054b50 &&
            end + 22 + buffer.readUInt16LE(end + 20) === buffer.length) {
            break;
        }
    }
    if (end < earliest) throw new Error('找不到电子书的 ZIP 文件目录。');

    const count = buffer.readUInt16LE(end + 10);
    const offset = buffer.readUInt32LE(end + 16);
    const length = buffer.readUInt32LE(end + 12);
    if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) ||
        buffer.readUInt16LE(end + 8) !== count || count === 0xffff ||
        offset + length > end) {
        throw new Error('不支持分卷或 ZIP64 文件，或者文件目录已损坏。');
    }

    const directoryEnd = offset + length;
    const entries = new Map();
    let cursor = offset;
    for (let i = 0; i < count; i += 1) {
        if (cursor + 46 > directoryEnd || buffer.readUInt32LE(cursor) !== 0x02014b50) {
            throw new Error('电子书的文件目录已损坏。');
        }
        const nameLength = buffer.readUInt16LE(cursor + 28);
        const extraLength = buffer.readUInt16LE(cursor + 30);
        const commentLength = buffer.readUInt16LE(cursor + 32);
        const next = cursor + 46 + nameLength + extraLength + commentLength;
        if (next > directoryEnd) throw new Error('电子书的文件目录项超出范围。');
        const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
        entries.set(name, {
            flags: buffer.readUInt16LE(cursor + 8),
            method: buffer.readUInt16LE(cursor + 10),
            compressedSize: buffer.readUInt32LE(cursor + 20),
            size: buffer.readUInt32LE(cursor + 24),
            localOffset: buffer.readUInt32LE(cursor + 42),
        });
        cursor = next;
    }

    function read(name, limit) {
        const entry = entries.get(name);
        if (!entry) throw new Error('电子书缺少目录所引用的资源。');
        const { flags, method, compressedSize, size, localOffset } = entry;
        if (flags & 1) throw new Error('无法读取加密的电子书资源。');
        if (size > limit || compressedSize > limit + 65536) throw new Error('单个资源超出读取上限。');
        if (localOffset + 30 > offset || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
            throw new Error('电子书资源的文件头已损坏。');
        }
        const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) +
            buffer.readUInt16LE(localOffset + 28);
        if (start + compressedSize > offset) throw new Error('电子书资源长度异常。');
        const bytes = buffer.subarray(start, start + compressedSize);
        let data;
        if (method === 0) data = bytes;
        else if (method === 8) data = inflateRawSync(bytes, { maxOutputLength: Math.max(1, size) });
        else throw new Error('这本电子书使用了暂不支持的 ZIP 压缩格式。');
        if (data.length !== size) throw new Error('电子书资源解压后的长度异常。');
        return data;
    }

    return { has: (name) => entries.has(name), names: () => entries.keys(), read };
}

const namedEntity = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(value) {
    return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (source, code) => {
        if (!code.startsWith('#')) return namedEntity[code.toLowerCase()];
        const hexadecimal = code[1].toLowerCase() === 'x';
        const point = Number.parseInt(code.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : source;
    });
}

function* markupTags(markup) {
    const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(?:[\w.-]+:)?([\w.-]+)(?=[/\s>])((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g;
    for (const tag of markup.matchAll(tags)) {
        if (!tag[1]) continue;
        const attributes = new Map();
        for (const attribute of tag[2].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
            attributes.set(attribute[1].toLowerCase(), decodeEntities(attribute[2] ?? attribute[3]));
        }
        yield { name: tag[1].toLowerCase(), attributes };
    }
}

function resolveReference(document, reference) {
    if (typeof reference !== 'string') return undefined;
    const href = reference.trim();
    if (/^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(href)) return undefined;
    try {
        const decoded = decodeURIComponent(href.split(/[?#]/, 1)[0]);
        if (!decoded || /[\\:\x00]/.test(decoded) || decoded.startsWith('/')) return undefined;
        const resource = path.normalize(path.join(path.dirname(document), decoded));
        return resource === '..' || resource.startsWith('../') ? undefined : resource;
    } catch {
        return undefined;
    }
}

function openImageEpub(buffer) {
    const zip = indexZip(buffer);
    const readMarkup = (name) => zip.read(name, MAX_MARKUP_BYTES).toString('utf8');
    const root = Array.from(markupTags(readMarkup('META-INF/container.xml')))
        .find((tag) => tag.name === 'rootfile');
    const packageReference = root?.attributes.get('full-path');
    const packagePath = resolveReference('container.xml', packageReference);
    if (!packagePath) throw new Error('EPUB 没有有效的书籍结构文件。');
    const manifest = new Map();
    const spine = [];
    for (const { name, attributes } of markupTags(readMarkup(packagePath))) {
        if (name === 'item') {
            manifest.set(attributes.get('id'), resolveReference(packagePath, attributes.get('href')));
        } else if (name === 'itemref' && attributes.has('idref')) {
            spine.push(attributes.get('idref'));
        }
    }

    const pages = [];
    function appendPage(resource) {
        const mime = resource && imageMimeByExtension.get(path.extname(resource).toLowerCase());
        if (!mime || !zip.has(resource)) return;
        if (pages.length === MAX_PAGES) throw new Error('这本 EPUB 超出 20,000 个图片页的上限。');
        pages.push({ resource, mime });
    }
    for (const id of spine) {
        const document = manifest.get(id);
        if (!document || !zip.has(document)) continue;
        const extension = path.extname(document).toLowerCase();
        if (imageMimeByExtension.has(extension)) {
            appendPage(document);
            continue;
        }
        if (!['.xhtml', '.html', '.htm', '.svg', '.xml'].includes(extension)) continue;
        for (const { name, attributes } of markupTags(readMarkup(document))) {
            if (name !== 'img' && name !== 'image') continue;
            const href = name === 'img' ? attributes.get('src') : attributes.get('href') ?? attributes.get('xlink:href');
            appendPage(resolveReference(document, href));
        }
    }
    if (!pages.length) {
        throw new Error('没有找到可显示的图片页。这个阅读器目前只支持图片型 EPUB，使用书内的本地光栅图。');
    }

    return createImageDocument(zip, pages);
}

const naturalPathOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function openImageCbz(buffer) {
    const zip = indexZip(buffer);
    const pages = [];
    for (const resource of zip.names()) {
        const sortPath = resource.replace(/\\/g, '/');
        const mime = imageMimeByExtension.get(path.extname(sortPath).toLowerCase());
        if (!mime || sortPath.split('/').some((part) =>
            !part || part.startsWith('.') || part.toLowerCase() === '__macosx')) continue;
        if (pages.length === MAX_PAGES) throw new Error('这本 CBZ 超出 20,000 个图片页的上限。');
        pages.push({ resource, sortPath, mime });
    }
    if (!pages.length) throw new Error('CBZ 没有可显示的本地图片页。');
    pages.sort((first, second) => {
        const naturalOrder = naturalPathOrder.compare(first.sortPath, second.sortPath);
        if (naturalOrder) return naturalOrder;
        if (first.resource < second.resource) return -1;
        return first.resource === second.resource ? 0 : 1;
    });
    return createImageDocument(zip, pages);
}

function createImageDocument(zip, pages) {
    return {
        pageCount: pages.length,
        readPage(index) {
            if (!Number.isInteger(index) || index < 0 || index >= pages.length) {
                throw new RangeError('页码超出范围。');
            }
            const { resource, mime } = pages[index];
            return { mime, data: zip.read(resource, MAX_IMAGE_BYTES) };
        },
    };
}

module.exports = { openImageEpub, openImageCbz };
