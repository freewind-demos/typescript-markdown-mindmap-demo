// 内置 HTTP 服务同时用于 Vite 开发插件和构建后的本机服务。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
// 构建产物只从 dist 目录读取，不开放任意静态磁盘路径。
import { readFile, realpath } from 'node:fs/promises';
// 直接以当前工程的位置作为默认示例基准，而不是调用终端所在目录。
import { fileURLToPath, pathToFileURL } from 'node:url';
// 路径检查在磁盘真实路径上执行，避免越界读取。
import path from 'node:path';
// 文件读写和图片保存共用 CLI 的事务入口。
import { load, mutate, saveImage, loadImage } from './store.ts';
// HTTP 边界显式检查操作形状，核心层继续验证操作内容。
import type { Operation } from './src/document.ts';
// 默认运行就能看到结果，不要求用户先选择文件。
export const exampleFile = fileURLToPath(new URL('./examples/requirements.md', import.meta.url));
// 本工具仅向本机浏览器开放文件操作；Vite 静态页面即使可被局域网访问也不能操作磁盘。
function authorize(request: IncomingMessage) {
  const address = request.socket.remoteAddress; if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address ?? '')) throw new Error('文件接口仅允许本机访问');
  const host = new URL(`http://${request.headers.host}`); if (!['localhost', '127.0.0.1', '[::1]'].includes(host.hostname)) throw new Error('无效的本机主机名');
  const origin = request.headers.origin; if (origin && new URL(origin).host !== host.host) throw new Error('拒绝跨站文件访问');
  if (request.headers['sec-fetch-site'] === 'cross-site') throw new Error('拒绝跨站文件访问'); // 包括没有 Origin 的图片请求。
}
// 图片和 JSON 都设置请求体上限，避免错误输入耗尽本机内存。
async function body(request: IncomingMessage) {
  let size = 0; const chunks: Buffer[] = []; // 按实际读取字节计数，不信任 Content-Length。
  for await (const chunk of request) { size += chunk.length; if (size > 20 * 1024 * 1024) throw new Error('单次请求不能超过 20 MB'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
// 错误保持 JSON 形状一致，浏览器无需猜测错误页面。
function json(response: ServerResponse, status: number, value: unknown) { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(value)); }
// 返回是否已经接管请求，供 Vite 中间件安全地继续处理其他路由。
export async function api(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://localhost'); if (!url.pathname.startsWith('/api/')) return false;
  try {
    authorize(request); const file = url.searchParams.get('file') || exampleFile; // URL 可以打开不同 Markdown，各页互不干扰。
    if (url.pathname === '/api/doc' && request.method === 'GET') json(response, 200, await load(file));
    else if (url.pathname === '/api/operation' && request.method === 'POST') {
      if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('操作请求必须使用 application/json');
      const payload = JSON.parse((await body(request)).toString('utf8')) as { operation: Operation; revision: string };
      if (!payload.operation || !['add', 'update', 'delete', 'apply', 'reject'].includes(payload.operation.type) || typeof payload.revision !== 'string' || !payload.revision) throw new Error('操作或文件版本无效');
      if ('propose' in payload.operation && payload.operation.propose !== undefined && typeof payload.operation.propose !== 'boolean') throw new Error('propose 必须为布尔值');
      json(response, 200, await mutate(file, payload.operation, payload.revision)); // 网页禁止无版本保存。
    } else if (url.pathname === '/api/image' && request.method === 'POST') json(response, 200, { source: await saveImage(file, request.headers['content-type'] ?? '', await body(request)) });
    else if (url.pathname === '/api/image' && request.method === 'GET') {
      const image = await loadImage(file, url.searchParams.get('src') ?? ''); response.writeHead(200, { 'Content-Type': image.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }); response.end(image.bytes);
    } else json(response, 404, { error: '接口不存在' });
  } catch (error) { json(response, 400, { error: error instanceof Error ? error.message : '文件操作失败' }); } // 不输出文档或图片内容到日志。
  return true;
}
// pnpm start 服务生产构建；开发模式由 Vite 挂载相同 API。
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const directory = fileURLToPath(new URL('./dist', import.meta.url)); // 启动前需要先编译前端。
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  createServer(async (request, response) => {
    if (await api(request, response)) return; // 文件接口优先于 SPA 静态页面。
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname); const target = await realpath(path.join(directory, pathname === '/' ? 'index.html' : pathname));
      if (!target.startsWith(`${await realpath(directory)}${path.sep}`)) throw new Error('路径越界');
      response.writeHead(200, { 'Content-Type': types[path.extname(target)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' }); response.end(await readFile(target));
    } catch { response.writeHead(404); response.end('Not found'); }
  }).listen(3000, '127.0.0.1', () => console.log('需求导图：http://localhost:3000'));
}
