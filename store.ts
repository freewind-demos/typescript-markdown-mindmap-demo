// 文件系统操作仅在本机服务和 CLI 中执行，浏览器不直接持有磁盘能力。
import { createHash, randomUUID } from 'node:crypto';
// 原子重命名与排他目录锁避免页面和多个 CLI 同时覆盖文件。
import { mkdir, readFile, writeFile, rename, rm, realpath } from 'node:fs/promises';
// 解析同名资源目录，路径不依赖全局“当前文档”。
import path from 'node:path';
// 所有入口使用同一份格式和操作语义。
import { parse, serialize, operate, type Operation } from './src/document.ts';
// 返回原始文本校验值，拒绝基于旧内容的界面保存。
export const revisionOf = (text: string) => createHash('sha256').update(text).digest('hex');
// 必须使用真实路径锁定，避免相对路径或符号链接绕过同文档锁。
export async function documentPath(file: string) { if (!file || path.extname(file).toLowerCase() !== '.md') throw new Error('请选择 .md 文件'); return realpath(path.resolve(file)); }
// 每次读取实时解析，磁盘错误或格式错误均明确上报。
export async function load(file: string) { const full = await documentPath(file); const text = await readFile(full, 'utf8'); return { file: full, revision: revisionOf(text), doc: parse(text) }; }
// ponytail: 单文件短时目录锁；争用直接报错，不做后台重试或复杂锁服务。
export async function mutate(file: string, operation: Operation, revision?: string) {
  const full = await documentPath(file); const lock = `${full}.lock`; // 各文档独立互斥，不串行化无关文件。
  try { await mkdir(lock); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('文档正在被其他操作写入，请稍后重试'); throw error; }
  const temporary = `${full}.${randomUUID()}.tmp`; // 临时文件也留在同文件系统内。
  try {
    const current = await load(full); // 获取锁之后重新读，CLI 不会沿用缓存。
    if (revision && revision !== current.revision) throw new Error('文件已被其他操作修改，请重新打开编辑器；当前输入尚未保存');
    const { doc, id } = operate(current.doc, operation); const text = serialize(doc); // 失败前不触碰正式文件。
    await writeFile(temporary, text, { flag: 'wx' }); // 不覆盖任何已有文件。
    if (revisionOf(await readFile(full, 'utf8')) !== current.revision) throw new Error('文件被外部编辑器修改，本次写入已停止'); // 尽量保护不使用本工具锁的写入。
    await rename(temporary, full); return { file: full, revision: revisionOf(text), doc, id }; // 单次替换避免半文件。
  } finally { await rm(temporary, { force: true }); await rm(lock, { recursive: true }); }
}
// 图片目录按 Markdown 文件基名生成，不使用公共 images 目录。
export function assetsPath(file: string) { return path.join(path.dirname(file), `${path.basename(file, path.extname(file))}.assets`); }
// 浏览器粘贴仅接受可内嵌显示的常见位图，避免将活动内容作为图片回送。
const imageTypes: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
// 路径由服务生成，上传者不能指定磁盘文件名。
export async function saveImage(file: string, type: string, bytes: Buffer) {
  const full = await documentPath(file); const ext = imageTypes[type]; if (!ext || !bytes.length) throw new Error('仅支持 PNG、JPEG、WebP、GIF、AVIF 图片');
  const directory = assetsPath(full); await mkdir(directory, { recursive: true }); const name = `pasted-${randomUUID()}.${ext}`;
  await writeFile(path.join(directory, name), bytes, { flag: 'wx' }); return `${encodeURIComponent(path.basename(directory))}/${name}`; // Markdown 始终使用正斜杠。
}
// 图片读取限制在当前文档的同名资源目录，不允许任意文件下载。
export async function loadImage(file: string, source: string) {
  const full = await documentPath(file); const directory = await realpath(assetsPath(full)); const target = await realpath(path.resolve(path.dirname(full), decodeURIComponent(source)));
  if (!target.startsWith(`${directory}${path.sep}`)) throw new Error('图片不属于当前文档的 .assets 目录');
  const extension = path.extname(target).slice(1).toLowerCase(); const type = Object.entries(imageTypes).find(([, ext]) => ext === extension || (ext === 'jpg' && extension === 'jpeg'))?.[0];
  if (!type) throw new Error('不支持此图片格式'); return { bytes: await readFile(target), type };
}
